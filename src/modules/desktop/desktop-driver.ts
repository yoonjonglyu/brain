// src/modules/desktop/desktop-driver.ts
// Cross-Platform App-Agnostic Desktop Driver with Persistent Hidden Win32 + UIA Worker
// Coordinates default to normalized 0..1000 space (independent of physical DPI/resolution).

import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import readline from 'readline';
import { spawn, execFile, ChildProcessWithoutNullStreams } from 'child_process';
import pathGuard from '../../guards/path-guard.js';
import computerUseGuard from './computer-use-guard.js';
import desktopSessionProbe, { type DesktopSessionHealth } from './session-probe.js';
import type {
  CaptureOptions,
  CaptureResult,
  DesktopActionResult,
  DesktopExecutor,
  DesktopPoint,
  DesktopRect,
  RawCapturePayload,
  ScreenInfo,
  UiElementMark,
  WindowInfo,
} from './types.js';

const POWERSHELL_BRIDGE_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

$uiaAsm = [System.Reflection.Assembly]::LoadWithPartialName("UIAutomationClient")
$uiaTypesAsm = [System.Reflection.Assembly]::LoadWithPartialName("UIAutomationTypes")
$hasUia = ($null -ne $uiaAsm) -and ($null -ne $uiaTypesAsm)

$refs = @("System.Drawing.dll", "System.Windows.Forms.dll")
if ($hasUia) {
  $refs += $uiaAsm.Location
  $refs += $uiaTypesAsm.Location
}

$code = @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Diagnostics;
using System.Threading;
using System.Windows.Forms;

public static class BrainDesktopBridge {
  [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr dpiContext);
  [DllImport("user32.dll")] private static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] private static extern bool GetCursorPos(out POINT lpPoint);
  [DllImport("user32.dll")] private static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll", SetLastError = true)] private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
  [DllImport("user32.dll")] private static extern short VkKeyScanEx(char ch, IntPtr dwhkl);
  [DllImport("user32.dll")] private static extern IntPtr GetKeyboardLayout(uint idThread);

  private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }

  [StructLayout(LayoutKind.Sequential)]
  private struct INPUT {
    public uint type;
    public InputUnion u;
  }
  [StructLayout(LayoutKind.Explicit)]
  private struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public HARDWAREINPUT hi;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct MOUSEINPUT {
    public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct KEYBDINPUT {
    public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct HARDWAREINPUT { public uint uMsg; public ushort wParamL; public ushort wParamH; }

  private const uint INPUT_KEYBOARD = 1;
  private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
  private const uint KEYEVENTF_KEYUP = 0x0002;
  private const uint KEYEVENTF_UNICODE = 0x0004;

  private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
  private const uint MOUSEEVENTF_LEFTUP = 0x0004;
  private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
  private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
  private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
  private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
  private const uint MOUSEEVENTF_WHEEL = 0x0800;
  private const uint MOUSEEVENTF_HWHEEL = 0x1000;

  static BrainDesktopBridge() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
    catch { try { SetProcessDPIAware(); } catch {} }
  }

  public static Dictionary<string, object> GetScreenInfo() {
    var vs = SystemInformation.VirtualScreen;
    var ps = Screen.PrimaryScreen != null ? Screen.PrimaryScreen.Bounds : vs;
    double scale = 1.0;
    try {
      using (var g = Graphics.FromHwnd(IntPtr.Zero)) {
        scale = Math.Round(g.DpiX / 96.0, 2);
      }
    } catch {}
    return new Dictionary<string, object> {
      { "virtualLeft", vs.Left },
      { "virtualTop", vs.Top },
      { "virtualWidth", vs.Width },
      { "virtualHeight", vs.Height },
      { "primaryWidth", ps.Width },
      { "primaryHeight", ps.Height },
      { "dpiScale", scale }
    };
  }

  public static Dictionary<string, object> GetCursorPosition() {
    POINT p;
    GetCursorPos(out p);
    return new Dictionary<string, object> { { "x", p.X }, { "y", p.Y } };
  }

  private static Dictionary<string, object> BuildWindowDict(IntPtr hwnd, IntPtr fgHwnd) {
    int len = GetWindowTextLength(hwnd);
    StringBuilder sb = new StringBuilder(len + 1);
    GetWindowText(hwnd, sb, sb.Capacity);
    RECT r;
    GetWindowRect(hwnd, out r);
    uint pid = 0;
    GetWindowThreadProcessId(hwnd, out pid);
    string procName = "";
    try { procName = Process.GetProcessById((int)pid).ProcessName; } catch {}
    return new Dictionary<string, object> {
      { "handle", hwnd.ToInt64().ToString() },
      { "pid", (int)pid },
      { "processName", procName },
      { "title", sb.ToString() },
      { "bounds", new Dictionary<string, object> {
        { "x", r.Left }, { "y", r.Top },
        { "width", Math.Max(0, r.Right - r.Left) },
        { "height", Math.Max(0, r.Bottom - r.Top) }
      }},
      { "isActive", hwnd == fgHwnd },
      { "isMinimized", IsIconic(hwnd) },
      { "isMaximized", IsZoomed(hwnd) }
    };
  }

  public static List<Dictionary<string, object>> ListWindows(string filter) {
    var list = new List<Dictionary<string, object>>();
    IntPtr fg = GetForegroundWindow();
    string needle = string.IsNullOrEmpty(filter) ? null : filter.ToLowerInvariant();
    EnumWindows((hwnd, lParam) => {
      if (!IsWindowVisible(hwnd)) return true;
      int len = GetWindowTextLength(hwnd);
      if (len <= 0) return true;
      RECT r;
      if (!GetWindowRect(hwnd, out r)) return true;
      if ((r.Right - r.Left) <= 10 || (r.Bottom - r.Top) <= 10) return true;
      var info = BuildWindowDict(hwnd, fg);
      if (needle != null) {
        string title = ((string)info["title"]).ToLowerInvariant();
        string proc = ((string)info["processName"]).ToLowerInvariant();
        if (!title.Contains(needle) && !proc.Contains(needle)) return true;
      }
      list.Add(info);
      return true;
    }, IntPtr.Zero);
    return list;
  }

  public static Dictionary<string, object> GetActiveWindow() {
    IntPtr fg = GetForegroundWindow();
    if (fg == IntPtr.Zero) return null;
    return BuildWindowDict(fg, fg);
  }

  public static Dictionary<string, object> FocusWindow(string target) {
    IntPtr targetHwnd = IntPtr.Zero;
    long numericHandle;
    if (long.TryParse(target, out numericHandle)) {
      IntPtr candidate = new IntPtr(numericHandle);
      if (IsWindowVisible(candidate)) targetHwnd = candidate;
    }
    if (targetHwnd == IntPtr.Zero) {
      var wins = ListWindows(target);
      if (wins.Count > 0) {
        targetHwnd = new IntPtr(long.Parse((string)wins[0]["handle"]));
      }
    }
    if (targetHwnd == IntPtr.Zero) {
      return new Dictionary<string, object> { { "success", false }, { "error", "No matching visible window found" } };
    }
    if (IsIconic(targetHwnd)) ShowWindow(targetHwnd, 9);
    BringWindowToTop(targetHwnd);
    SetForegroundWindow(targetHwnd);
    Thread.Sleep(60);
    return new Dictionary<string, object> {
      { "success", true },
      { "window", BuildWindowDict(targetHwnd, GetForegroundWindow()) }
    };
  }

  public static void Move(int x, int y) {
    SetCursorPos(x, y);
  }

  public static void Click(int x, int y, string button, bool doubleClick) {
    SetCursorPos(x, y);
    Thread.Sleep(25);
    uint downFlag = MOUSEEVENTF_LEFTDOWN;
    uint upFlag = MOUSEEVENTF_LEFTUP;
    if (button == "right") { downFlag = MOUSEEVENTF_RIGHTDOWN; upFlag = MOUSEEVENTF_RIGHTUP; }
    else if (button == "middle") { downFlag = MOUSEEVENTF_MIDDLEDOWN; upFlag = MOUSEEVENTF_MIDDLEUP; }

    mouse_event(downFlag, 0, 0, 0, UIntPtr.Zero);
    mouse_event(upFlag, 0, 0, 0, UIntPtr.Zero);
    if (doubleClick) {
      Thread.Sleep(55);
      mouse_event(downFlag, 0, 0, 0, UIntPtr.Zero);
      mouse_event(upFlag, 0, 0, 0, UIntPtr.Zero);
    }
  }

  public static void Drag(int x1, int y1, int x2, int y2, string button) {
    uint downFlag = MOUSEEVENTF_LEFTDOWN;
    uint upFlag = MOUSEEVENTF_LEFTUP;
    if (button == "right") { downFlag = MOUSEEVENTF_RIGHTDOWN; upFlag = MOUSEEVENTF_RIGHTUP; }
    else if (button == "middle") { downFlag = MOUSEEVENTF_MIDDLEDOWN; upFlag = MOUSEEVENTF_MIDDLEUP; }

    SetCursorPos(x1, y1);
    Thread.Sleep(35);
    mouse_event(downFlag, 0, 0, 0, UIntPtr.Zero);
    Thread.Sleep(40);
    int steps = 12;
    for (int i = 1; i <= steps; i++) {
      int ix = x1 + ((x2 - x1) * i) / steps;
      int iy = y1 + ((y2 - y1) * i) / steps;
      SetCursorPos(ix, iy);
      Thread.Sleep(12);
    }
    mouse_event(upFlag, 0, 0, 0, UIntPtr.Zero);
  }

  public static void Scroll(int x, int y, int deltaX, int deltaY) {
    SetCursorPos(x, y);
    Thread.Sleep(20);
    if (deltaY != 0) mouse_event(MOUSEEVENTF_WHEEL, 0, 0, deltaY, UIntPtr.Zero);
    if (deltaX != 0) mouse_event(MOUSEEVENTF_HWHEEL, 0, 0, deltaX, UIntPtr.Zero);
  }

  private static void SendVk(ushort vk, bool up) {
    INPUT inp = new INPUT();
    inp.type = INPUT_KEYBOARD;
    inp.u.ki.wVk = vk;
    inp.u.ki.dwFlags = up ? KEYEVENTF_KEYUP : 0;
    if (vk >= 0x21 && vk <= 0x2E || vk == 0x5B || vk == 0x5C) {
      inp.u.ki.dwFlags |= KEYEVENTF_EXTENDEDKEY;
    }
    SendInput(1, new INPUT[] { inp }, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void TypeUnicode(string text) {
    if (string.IsNullOrEmpty(text)) return;
    for (int i = 0; i < text.Length; i++) {
      char c = text[i];
      if (c == '\\r') continue;
      if (c == '\\n') {
        SendVk(0x0D, false); SendVk(0x0D, true);
        continue;
      }
      if (c == '\\t') {
        SendVk(0x09, false); SendVk(0x09, true);
        continue;
      }
      INPUT down = new INPUT();
      down.type = INPUT_KEYBOARD;
      down.u.ki.wVk = 0;
      down.u.ki.wScan = (ushort)c;
      down.u.ki.dwFlags = KEYEVENTF_UNICODE;

      INPUT up = new INPUT();
      up.type = INPUT_KEYBOARD;
      up.u.ki.wVk = 0;
      up.u.ki.wScan = (ushort)c;
      up.u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;

      SendInput(2, new INPUT[] { down, up }, Marshal.SizeOf(typeof(INPUT)));
    }
  }

  private static ushort ResolveVk(string token) {
    switch (token.ToLowerInvariant()) {
      case "ctrl": case "control": return 0x11;
      case "shift": return 0x10;
      case "alt": case "menu": return 0x12;
      case "win": case "meta": case "super": case "cmd": return 0x5B;
      case "enter": case "return": return 0x0D;
      case "esc": case "escape": return 0x1B;
      case "tab": return 0x09;
      case "space": return 0x20;
      case "backspace": case "bs": return 0x08;
      case "delete": case "del": return 0x2E;
      case "insert": case "ins": return 0x2D;
      case "home": return 0x24;
      case "end": return 0x23;
      case "pageup": case "pgup": return 0x21;
      case "pagedown": case "pgdn": return 0x22;
      case "left": return 0x25;
      case "up": return 0x26;
      case "right": return 0x27;
      case "down": return 0x28;
      case "f1": return 0x70; case "f2": return 0x71; case "f3": return 0x72; case "f4": return 0x73;
      case "f5": return 0x74; case "f6": return 0x75; case "f7": return 0x76; case "f8": return 0x77;
      case "f9": return 0x78; case "f10": return 0x79; case "f11": return 0x7A; case "f12": return 0x7B;
      default:
        if (token.Length == 1) {
          char ch = char.ToUpperInvariant(token[0]);
          if ((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) return (ushort)ch;
          short vkScan = VkKeyScanEx(token[0], GetKeyboardLayout(0));
          if (vkScan != -1) return (ushort)(vkScan & 0xFF);
        }
        return 0;
    }
  }

  public static void SendHotkey(string keys) {
    var parts = keys.Split(new char[] { '+', ' ' }, StringSplitOptions.RemoveEmptyEntries);
    var vks = new List<ushort>();
    foreach (var p in parts) {
      ushort vk = ResolveVk(p.Trim());
      if (vk != 0) vks.Add(vk);
    }
    if (vks.Count == 0) throw new ArgumentException("No valid keys in hotkey: " + keys);
    foreach (ushort vk in vks) { SendVk(vk, false); Thread.Sleep(15); }
    for (int i = vks.Count - 1; i >= 0; i--) { SendVk(vks[i], true); Thread.Sleep(10); }
  }

  private static ImageCodecInfo GetEncoder(ImageFormat format) {
    foreach (var codec in ImageCodecInfo.GetImageEncoders()) {
      if (codec.FormatID == format.Guid) return codec;
    }
    return null;
  }

  public static Dictionary<string, object> Capture(
    string format, int quality, int maxWidth, bool drawGrid, string hwndStr, string savePath, bool includeBase64,
    List<Dictionary<string, object>> somMarks
  ) {
    Rectangle captureRect = SystemInformation.VirtualScreen;
    if (!string.IsNullOrEmpty(hwndStr)) {
      long hwndVal;
      if (long.TryParse(hwndStr, out hwndVal)) {
        RECT r;
        if (GetWindowRect(new IntPtr(hwndVal), out r) && (r.Right - r.Left) > 10 && (r.Bottom - r.Top) > 10) {
          captureRect = new Rectangle(r.Left, r.Top, r.Right - r.Left, r.Bottom - r.Top);
        }
      }
    }

    using (Bitmap raw = new Bitmap(captureRect.Width, captureRect.Height, PixelFormat.Format24bppRgb)) {
      using (Graphics g = Graphics.FromImage(raw)) {
        g.CopyFromScreen(captureRect.Left, captureRect.Top, 0, 0, captureRect.Size, CopyPixelOperation.SourceCopy);
      }

      int outW = raw.Width;
      int outH = raw.Height;
      if (maxWidth > 0 && raw.Width > maxWidth) {
        outW = maxWidth;
        outH = Math.Max(1, (int)Math.Round(raw.Height * ((double)maxWidth / raw.Width)));
      }

      using (Bitmap finalBmp = new Bitmap(outW, outH, PixelFormat.Format24bppRgb)) {
        using (Graphics g = Graphics.FromImage(finalBmp)) {
          g.InterpolationMode = InterpolationMode.HighQualityBicubic;
          g.SmoothingMode = SmoothingMode.AntiAlias;
          g.DrawImage(raw, 0, 0, outW, outH);

          if (drawGrid) {
            using (Pen gridPen = new Pen(Color.FromArgb(95, 0, 229, 255), 1))
            using (Font gridFont = new Font("Consolas", 9, FontStyle.Bold))
            using (Brush bgBrush = new SolidBrush(Color.FromArgb(145, 0, 0, 0)))
            using (Brush fgBrush = new SolidBrush(Color.FromArgb(220, 0, 240, 255))) {
              for (int step = 100; step <= 900; step += 100) {
                int x = (int)Math.Round(step * outW / 1000.0);
                int y = (int)Math.Round(step * outH / 1000.0);
                g.DrawLine(gridPen, x, 0, x, outH);
                g.DrawLine(gridPen, 0, y, outW, y);
                g.FillRectangle(bgBrush, x + 2, 2, 26, 14);
                g.DrawString(step.ToString(), gridFont, fgBrush, x + 3, 2);
                g.FillRectangle(bgBrush, 2, y + 2, 26, 14);
                g.DrawString(step.ToString(), gridFont, fgBrush, 3, y + 2);
              }
            }
          }

          if (somMarks != null && somMarks.Count > 0) {
            double sx = (double)outW / Math.Max(1, captureRect.Width);
            double sy = (double)outH / Math.Max(1, captureRect.Height);
            using (Pen boxPen = new Pen(Color.FromArgb(215, 255, 82, 82), 2))
            using (Font badgeFont = new Font("Consolas", 9, FontStyle.Bold))
            using (Brush badgeBg = new SolidBrush(Color.FromArgb(235, 220, 38, 38)))
            using (Brush badgeFg = new SolidBrush(Color.White)) {
              foreach (var m in somMarks) {
                int id = Convert.ToInt32(m["id"]);
                int bx = Convert.ToInt32(m["x"]) - captureRect.Left;
                int by = Convert.ToInt32(m["y"]) - captureRect.Top;
                int bw = Convert.ToInt32(m["w"]);
                int bh = Convert.ToInt32(m["h"]);
                int dx = (int)Math.Round(bx * sx);
                int dy = (int)Math.Round(by * sy);
                int dw = Math.Max(8, (int)Math.Round(bw * sx));
                int dh = Math.Max(8, (int)Math.Round(bh * sy));
                if (dx + dw < 0 || dy + dh < 0 || dx > outW || dy > outH) continue;
                g.DrawRectangle(boxPen, dx, dy, dw, dh);
                string tag = "[" + id + "]";
                SizeF sz = g.MeasureString(tag, badgeFont);
                int tx = Math.Max(0, Math.Min(outW - (int)sz.Width - 2, dx));
                int ty = Math.Max(0, dy - 16);
                g.FillRectangle(badgeBg, tx, ty, (int)sz.Width + 2, 16);
                g.DrawString(tag, badgeFont, badgeFg, tx + 1, ty + 1);
              }
            }
          }
        }

        byte[] encodedBytes;
        using (var ms = new MemoryStream()) {
          if (format == "png") {
            finalBmp.Save(ms, ImageFormat.Png);
          } else {
            ImageCodecInfo jpgEncoder = GetEncoder(ImageFormat.Jpeg);
            if (jpgEncoder != null) {
              var encParams = new EncoderParameters(1);
              encParams.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)Math.Max(20, Math.Min(95, quality)));
              finalBmp.Save(ms, jpgEncoder, encParams);
            } else {
              finalBmp.Save(ms, ImageFormat.Jpeg);
            }
          }
          encodedBytes = ms.ToArray();
        }

        if (!string.IsNullOrEmpty(savePath)) {
          string dir = Path.GetDirectoryName(savePath);
          if (!string.IsNullOrEmpty(dir) && !Directory.Exists(dir)) Directory.CreateDirectory(dir);
          File.WriteAllBytes(savePath, encodedBytes);
        }

        return new Dictionary<string, object> {
          { "format", format },
          { "width", outW },
          { "height", outH },
          { "originalWidth", captureRect.Width },
          { "originalHeight", captureRect.Height },
          { "captureBounds", new Dictionary<string, object> {
            { "x", captureRect.Left },
            { "y", captureRect.Top },
            { "width", captureRect.Width },
            { "height", captureRect.Height }
          }},
          { "sizeBytes", encodedBytes.Length },
          { "base64", includeBase64 ? Convert.ToBase64String(encodedBytes) : "" }
        };
      }
    }
  }
}
"@

Add-Type -TypeDefinition $code -ReferencedAssemblies $refs

function Get-UiTreeElements($hwndStr, [int]$maxElements) {
  $result = New-Object System.Collections.ArrayList
  if (-not $hasUia) { return ,$result }
  try {
    $hwndPtr = [IntPtr]::Zero
    if ($hwndStr) {
      $hwndVal = [long]0
      if ([long]::TryParse($hwndStr, [ref]$hwndVal)) {
        $hwndPtr = [IntPtr]$hwndVal
      }
    }
    $root = if ($hwndPtr -ne [IntPtr]::Zero) {
      [System.Windows.Automation.AutomationElement]::FromHandle($hwndPtr)
    } else {
      $fg = [BrainDesktopBridge]::GetActiveWindow()
      $fgHandle = [long]0
      if ($null -ne $fg -and $fg["handle"] -and [long]::TryParse("$($fg['handle'])", [ref]$fgHandle)) {
        [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$fgHandle)
      } else {
        $null
      }
    }
    if ($null -eq $root) { return ,$result }

    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $queue = New-Object System.Collections.Queue
    $queue.Enqueue(@($root, 0))
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $allowedTypes = @(
      "ControlType.Button", "ControlType.Edit", "ControlType.MenuItem",
      "ControlType.TabItem", "ControlType.ListItem", "ControlType.TreeItem",
      "ControlType.CheckBox", "ControlType.RadioButton", "ControlType.ComboBox",
      "ControlType.Hyperlink", "ControlType.Document", "ControlType.MenuBar"
    )

    while ($queue.Count -gt 0 -and $result.Count -lt $maxElements -and $sw.ElapsedMilliseconds -lt 900) {
      $pair = $queue.Dequeue()
      $node = $pair[0]
      $depth = $pair[1]
      if ($depth -gt 0) {
        try {
          $cur = $node.Current
          $rect = $cur.BoundingRectangle
          $ctype = if ($cur.ControlType) { $cur.ControlType.ProgrammaticName } else { "" }
          $name = if ($cur.Name) { $cur.Name.Trim() } else { "" }
          $isOff = $cur.IsOffscreen
          $validRect = -not $rect.IsEmpty -and $rect.Width -gt 4 -and $rect.Height -gt 4 -and $rect.Width -lt 3000
          $interesting = ($allowedTypes -contains $ctype) -or ($ctype -eq "ControlType.Custom" -and $name.Length -gt 0)
          if (-not $isOff -and $validRect -and $interesting) {
            $shortName = if ($name.Length -gt 80) { $name.Substring(0, 80) } else { $name }
            $shortType = ($ctype -replace '^ControlType\.', '')
            $autoId = if ($cur.AutomationId) { "$($cur.AutomationId)" } else { "" }
            [void]$result.Add(@{
              name = $shortName
              controlType = $shortType
              automationId = $autoId
              isEnabled = [bool]$cur.IsEnabled
              isOffscreen = [bool]$isOff
              boundsPhysical = @{
                x = [int][Math]::Round($rect.Left)
                y = [int][Math]::Round($rect.Top)
                width = [int][Math]::Round($rect.Width)
                height = [int][Math]::Round($rect.Height)
              }
            })
          }
        } catch {}
      }
      if ($depth -lt 7) {
        try {
          $child = $walker.GetFirstChild($node)
          $siblingCap = 0
          while ($null -ne $child -and $siblingCap -lt 60 -and $sw.ElapsedMilliseconds -lt 900) {
            $queue.Enqueue(@($child, ($depth + 1)))
            $child = $walker.GetNextSibling($child)
            $siblingCap++
          }
        } catch {}
      }
    }
  } catch {}
  return ,$result
}

[Console]::Out.WriteLine('{"ready":true}')
[Console]::Out.Flush()

while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $reqId = ""
  try {
    $req = $line | ConvertFrom-Json
    $reqId = "$($req.id)"
    $op = "$($req.op)"
    $p = $req.params
    $data = $null

    switch ($op) {
      "getScreenInfo" {
        $data = [BrainDesktopBridge]::GetScreenInfo()
      }
      "getCursorPosition" {
        $data = [BrainDesktopBridge]::GetCursorPosition()
      }
      "listWindows" {
        $f = if ($null -ne $p -and $null -ne $p.filter) { "$($p.filter)" } else { "" }
        $data = @([BrainDesktopBridge]::ListWindows($f))
      }
      "getActiveWindow" {
        $data = [BrainDesktopBridge]::GetActiveWindow()
      }
      "focusWindow" {
        $data = [BrainDesktopBridge]::FocusWindow("$($p.target)")
      }
      "move" {
        [BrainDesktopBridge]::Move([int]$p.x, [int]$p.y)
        $data = @{ moved = $true }
      }
      "click" {
        [BrainDesktopBridge]::Click([int]$p.x, [int]$p.y, "$($p.button)", [bool]$p.doubleClick)
        $data = @{ clicked = $true }
      }
      "drag" {
        [BrainDesktopBridge]::Drag([int]$p.x1, [int]$p.y1, [int]$p.x2, [int]$p.y2, "$($p.button)")
        $data = @{ dragged = $true }
      }
      "scroll" {
        [BrainDesktopBridge]::Scroll([int]$p.x, [int]$p.y, [int]$p.deltaX, [int]$p.deltaY)
        $data = @{ scrolled = $true }
      }
      "typeText" {
        [BrainDesktopBridge]::TypeUnicode("$($p.text)")
        $data = @{ typed = $true }
      }
      "sendHotkey" {
        [BrainDesktopBridge]::SendHotkey("$($p.keys)")
        $data = @{ hotkeySent = $true }
      }
      "getUiTree" {
        $hwndVal = if ($null -ne $p -and $null -ne $p.hwnd) { "$($p.hwnd)" } else { "" }
        $maxEl = if ($null -ne $p -and $null -ne $p.maxElements) { [int]$p.maxElements } else { 60 }
        $data = @(Get-UiTreeElements $hwndVal $maxEl)
      }
      "capture" {
        $screen = [BrainDesktopBridge]::GetScreenInfo()
        $activeWin = [BrainDesktopBridge]::GetActiveWindow()
        $hwndVal = if ($null -ne $p -and $null -ne $p.hwnd) { "$($p.hwnd)" } else { "" }
        $needTree = [bool]$p.includeUiTree -or [bool]$p.drawSoM
        $uiList = @()
        $somMarks = New-Object 'System.Collections.Generic.List[System.Collections.Generic.Dictionary[string,object]]'
        if ($needTree) {
          $uiList = @(Get-UiTreeElements $hwndVal 55)
          $idx = 1
          foreach ($el in $uiList) {
            if ([bool]$p.drawSoM) {
              $d = New-Object 'System.Collections.Generic.Dictionary[string,object]'
              $d["id"] = $idx
              $d["x"] = [int]$el.boundsPhysical.x
              $d["y"] = [int]$el.boundsPhysical.y
              $d["w"] = [int]$el.boundsPhysical.width
              $d["h"] = [int]$el.boundsPhysical.height
              $somMarks.Add($d)
            }
            $idx++
          }
        }
        $saveP = if ($null -ne $p -and $null -ne $p.savePath) { "$($p.savePath)" } else { "" }
        $cap = [BrainDesktopBridge]::Capture(
          "$($p.format)", [int]$p.quality, [int]$p.maxWidth, [bool]$p.drawGrid,
          $hwndVal, $saveP, [bool]$p.includeBase64, $somMarks
        )
        $cap["screen"] = $screen
        $cap["activeWindow"] = $activeWin
        $cap["uiElements"] = @($uiList)
        $data = $cap
      }
      default {
        throw "Unknown op: $op"
      }
    }

    $resp = @{ id = $reqId; ok = $true; data = $data } | ConvertTo-Json -Depth 8 -Compress
    [Console]::Out.WriteLine($resp)
    [Console]::Out.Flush()
  } catch {
    $errResp = @{ id = $reqId; ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Depth 4 -Compress
    [Console]::Out.WriteLine($errResp)
    [Console]::Out.Flush()
  }
}
`;

function toArray<T>(val: any): T[] {
  if (Array.isArray(val)) return val;
  if (val && typeof val === 'object') return [val];
  return [];
}

function ensureBridgeScriptFile(): string {
  const hash = crypto.createHash('sha256').update(POWERSHELL_BRIDGE_SCRIPT).digest('hex').slice(0, 12);
  const scriptPath = path.join(os.tmpdir(), `brain-desktop-bridge-${hash}.ps1`);
  if (!fs.existsSync(scriptPath)) {
    const crlf = POWERSHELL_BRIDGE_SCRIPT.replace(/\r?\n/g, '\r\n');
    fs.writeFileSync(scriptPath, '\uFEFF' + crlf, 'utf8');
  }
  return scriptPath;
}

class WindowsBridgeExecutor implements DesktopExecutor {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private readyPromise: Promise<void> | null = null;
  private isStarting = false;
  private pending = new Map<string, { resolve: (val: any) => void; reject: (err: Error) => void; timer: NodeJS.Timeout }>();
  private reqCounter = 0;

  private syncWorkerRef(): void {
    const child = this.proc;
    if (!child) return;
    const active = this.isStarting || this.pending.size > 0;
    try {
      if (active) {
        child.ref?.();
        (child.stdin as any)?.ref?.();
        (child.stdout as any)?.ref?.();
        (child.stderr as any)?.ref?.();
      } else {
        child.unref?.();
        (child.stdin as any)?.unref?.();
        (child.stdout as any)?.unref?.();
        (child.stderr as any)?.unref?.();
      }
    } catch {}
  }

  private ensureWorker(): Promise<void> {
    if (this.proc && !this.proc.killed && this.readyPromise) {
      return this.readyPromise;
    }

    this.isStarting = true;
    this.readyPromise = new Promise<void>((resolveReady, rejectReady) => {
      const scriptPath = ensureBridgeScriptFile();
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      );
      this.proc = child;
      this.syncWorkerRef();

      let readyResolved = false;
      const bootTimer = setTimeout(() => {
        if (!readyResolved) {
          readyResolved = true;
          this.isStarting = false;
          try {
            child.kill();
          } catch {}
          this.cleanupProcess();
          rejectReady(new Error('Windows desktop bridge startup timed out (15s)'));
        }
      }, 15_000);

      const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
      rl.on('line', (rawLine: string) => {
        const line = rawLine.trim();
        if (!line) return;
        try {
          const msg: any = JSON.parse(line);
          if (msg.ready) {
            if (!readyResolved) {
              readyResolved = true;
              this.isStarting = false;
              clearTimeout(bootTimer);
              this.syncWorkerRef();
              resolveReady();
            }
            return;
          }
          if (msg.id && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id)!;
            this.pending.delete(msg.id);
            clearTimeout(entry.timer);
            this.syncWorkerRef();
            if (msg.ok) {
              entry.resolve(msg.data);
            } else {
              entry.reject(new Error(msg.error || 'Desktop bridge RPC error'));
            }
          }
        } catch {
          // Ignore non-JSON diagnostic noise
        }
      });

      let stderrBuf = '';
      child.stderr.on('data', (chunk) => {
        stderrBuf += chunk.toString('utf8');
        if (stderrBuf.length > 2000) stderrBuf = stderrBuf.slice(-2000);
      });

      child.on('exit', (code) => {
        this.isStarting = false;
        if (!readyResolved) {
          readyResolved = true;
          clearTimeout(bootTimer);
          rejectReady(new Error(`Windows desktop bridge exited early (${code}): ${stderrBuf}`));
        }
        this.cleanupProcess();
      });

      child.on('error', (err) => {
        this.isStarting = false;
        if (!readyResolved) {
          readyResolved = true;
          clearTimeout(bootTimer);
          rejectReady(err);
        }
        this.cleanupProcess();
      });
    });

    return this.readyPromise;
  }

  private cleanupProcess(): void {
    this.isStarting = false;
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('Windows desktop bridge closed'));
      this.pending.delete(id);
    }
    this.proc = null;
    this.readyPromise = null;
  }

  private async rpc<T = any>(op: string, params: Record<string, any> = {}, timeoutMs: number = 15_000): Promise<T> {
    await this.ensureWorker();
    if (!this.proc || this.proc.killed) {
      throw new Error('Windows desktop bridge is unavailable');
    }
    const id = `rpc_${++this.reqCounter}`;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.syncWorkerRef();
        reject(new Error(`Desktop bridge RPC "${op}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timer });
      this.syncWorkerRef();
      try {
        this.proc!.stdin.write(JSON.stringify({ id, op, params }) + '\n');
      } catch (err: any) {
        this.pending.delete(id);
        clearTimeout(timer);
        this.syncWorkerRef();
        reject(err);
      }
    });
  }

  async getScreenInfo(): Promise<ScreenInfo> {
    return this.rpc<ScreenInfo>('getScreenInfo');
  }

  async getCursorPosition(): Promise<DesktopPoint> {
    return this.rpc<DesktopPoint>('getCursorPosition');
  }

  async listWindows(filter?: string): Promise<WindowInfo[]> {
    const res = await this.rpc<WindowInfo[]>('listWindows', { filter: filter || '' });
    return toArray<WindowInfo>(res);
  }

  async getActiveWindow(): Promise<WindowInfo | null> {
    return this.rpc<WindowInfo | null>('getActiveWindow');
  }

  async focusWindow(target: string): Promise<{ success: boolean; window?: WindowInfo | null; error?: string }> {
    return this.rpc('focusWindow', { target });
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
    return this.rpc<RawCapturePayload>('capture', options);
  }

  async move(pxX: number, pxY: number): Promise<void> {
    await this.rpc('move', { x: Math.round(pxX), y: Math.round(pxY) });
  }

  async click(pxX: number, pxY: number, button: 'left' | 'right' | 'middle', doubleClick: boolean): Promise<void> {
    await this.rpc('click', { x: Math.round(pxX), y: Math.round(pxY), button, doubleClick });
  }

  async drag(fromPxX: number, fromPxY: number, toPxX: number, toPxY: number, button: 'left' | 'right' | 'middle'): Promise<void> {
    await this.rpc('drag', { x1: Math.round(fromPxX), y1: Math.round(fromPxY), x2: Math.round(toPxX), y2: Math.round(toPxY), button });
  }

  async scroll(pxX: number, pxY: number, deltaX: number, deltaY: number): Promise<void> {
    await this.rpc('scroll', { x: Math.round(pxX), y: Math.round(pxY), deltaX: Math.round(deltaX), deltaY: Math.round(deltaY) });
  }

  async typeText(text: string): Promise<void> {
    await this.rpc('typeText', { text });
  }

  async sendHotkey(keys: string): Promise<void> {
    await this.rpc('sendHotkey', { keys });
  }

  async getUiTree(hwnd?: string, maxElements: number = 60): Promise<any[]> {
    const res = await this.rpc('getUiTree', { hwnd: hwnd || '', maxElements });
    return toArray<any>(res);
  }

  dispose(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.end();
      } catch {}
      try {
        this.proc.kill();
      } catch {}
    }
    this.cleanupProcess();
  }
}

function execAsync(cmd: string, args: string[], timeoutMs: number = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) return reject(err);
      resolve(String(stdout || ''));
    });
  });
}

class PosixFallbackExecutor implements DesktopExecutor {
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

  private async ensureSafeToMutate(): Promise<DesktopActionResult | null> {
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

    const cursor = await this.exec.getCursorPosition();
    const takeover = computerUseGuard.checkHumanTakeover(cursor);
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
    const blocked = await this.ensureSafeToMutate();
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
    const blocked = await this.ensureSafeToMutate();
    if (blocked) return blocked;
    await this.exec.sendHotkey(keys);
    return { success: true, keys };
  }

  public async dispose(): Promise<void> {
    await this.exec.dispose?.();
  }
}

export const desktopDriver = DesktopDriver.getInstance();
export default desktopDriver;
