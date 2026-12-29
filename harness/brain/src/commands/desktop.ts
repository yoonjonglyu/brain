// src/commands/desktop.ts
// /desktop — Remote Desktop & App-Agnostic Computer Use Control Command

import { desktopDriver, computerUseGuard, remoteTunnel } from '../modules/desktop/index.js';
import { runDesktopOperation } from '../modules/desktop/operation-context.js';
import config from '../infra/config/index.js';
import { DEFAULT_SERVER_PORT } from '../infra/defaults.js';
import pathGuard from '../guards/path-guard.js';
import {
  hostResourceCollector,
  formatResourceReportMarkdown,
  formatResourceSummaryLine,
} from '../infra/telemetry/index.js';
import type { SlashCommandHandler, CommandContext, CommandExecutionResult } from './types.js';

export const desktopHandler: SlashCommandHandler = {
  name: 'desktop',
  aliases: ['cu', 'remote'],
  description: 'Remote Desktop, Host Resources & Computer Use control (/desktop [status|resources|snap|windows|focus|stop|resume|allow|hotkey|type|help])',
  usage: '[status|resources|snap|windows|focus|allow|hotkey|type|stop|resume|help]',
  category: 'system',
  async execute(args: string[], ctx: CommandContext): Promise<CommandExecutionResult> {
    const owner = `session:${ctx.session?.sessionId || "desktop-cli"}`;
    const sub = (args[0] || 'status').toLowerCase();
    const rest = args.slice(1).join(' ').trim();
    const port = Number(process.env.PORT) || Number(config.get('server.port', DEFAULT_SERVER_PORT)) || DEFAULT_SERVER_PORT;

    if (sub === 'help' || sub === '-h' || sub === '--help') {
      return {
        handled: true,
        output: [
          `=== 🖥️ /desktop (aliases: /cu, /remote) ===`,
          `Remote Desktop Cockpit, Host Resource Monitor & Computer Use control.`,
          ``,
          `• \`/desktop [status]\` — Platform, host resources 1-line summary, interactive session health, active window, Kill-Switch, Scope Lock, remote endpoints`,
          `• \`/desktop resources\` (aliases: \`res\`, \`stats\`, \`sys\`) — Detailed host resources (CPU %, RAM, Brain RSS/Heap/WAL, Disk volumes, optional NVIDIA GPU/VRAM/temp, Top 5 RAM & CPU processes)`,
          `• \`/desktop snap [window]\` — Capture desktop or window screenshot`,
          `• \`/desktop windows [filter]\` — List visible windows`,
          `• \`/desktop focus <title|process|handle>\` — Focus a window`,
          `• \`/desktop allow <app1,app2|clear>\` — Set or clear Window Scope Lock`,
          `• \`/desktop hotkey <combo>\` — Send keyboard shortcut (e.g. \`ctrl+s\`)`,
          `• \`/desktop type <text>\` — Type Unicode text into active window`,
          `• \`/desktop stop [reason]\` — Engage desktop Kill-Switch`,
          `• \`/desktop resume\` — Clear Kill-Switch and resume automation`,
          ``,
          `Web Cockpit: Mission Control card (#ov-resources-card) · Remote Desktop strip (#desk-resource-strip)`,
          `HTTP API: \`GET /v1/dashboard/resources[?fresh=1]\` · \`GET /v1/desktop/resources[?fresh=1]\``,
        ].join('\n'),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'resources' || sub === 'res' || sub === 'stats' || sub === 'sys') {
      const snap = await hostResourceCollector.collect({
        force: true,
        includeSlow: true,
        workspaceRoot: pathGuard.getWorkspaceRoot(),
        sampleWindowMs: 120,
      });
      return {
        handled: true,
        output: formatResourceReportMarkdown(snap),
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'snap' || sub === 'screenshot' || sub === 'capture') {
      let cap: any;
      try {
        cap = await runDesktopOperation(owner, 'frame', () => desktopDriver.capture({
          format: 'jpeg',
          drawSoM: false,
          drawGrid: false,
          includeUiTree: false,
          includeBase64: true,
          windowQuery: rest || undefined,
        }));
      } catch (err: any) {
        return {
          handled: true,
          output: `❌ **화면 캡처 실패**\n${err?.message || String(err)}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      if (!cap.success) {
        const hint = cap.remediation ? `\n• **Fix:** \`${cap.remediation}\`` : '';
        return {
          handled: true,
          output: `❌ **화면 캡처 실패**\n${cap.error || 'Screen capture failed'}${hint}`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const winLabel = cap.activeWindow?.processName
        ? `${cap.activeWindow.processName} — ${cap.activeWindow.title}`
        : 'Desktop';
      return {
        handled: true,
        output: `📸 **데스크톱 스냅샷 캡처 완료** (${cap.width}x${cap.height})\n• **Active Window:** ${winLabel}`,
        attachments: cap.base64
          ? [
              {
                type: 'photo',
                base64: cap.base64,
                mimeType: cap.mimeType,
                filename: `desktop_${Date.now()}.jpg`,
                caption: `🖥️ ${winLabel} (${cap.width}x${cap.height})`,
              },
            ]
          : [],
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'stop' || sub === 'kill') {
      const policy = computerUseGuard.engageKillSwitch(rest || 'Engaged via /desktop stop');
      return {
        handled: true,
        output: `🛑 **Desktop Kill-Switch Engaged**\nAll GUI clicks, typing, hotkeys, and desktop automation loops are paused.\n• Updated: \`${policy.killSwitchUpdatedAt}\`\n• Resume with: \`/desktop resume\``,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'resume' || sub === 'start') {
      const policy = computerUseGuard.resumeKillSwitch();
      return {
        handled: true,
        output: `▶️ **Desktop Automation Resumed**\nKill-Switch cleared at \`${policy.killSwitchUpdatedAt}\`.`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'allow') {
      if (!rest || rest === 'clear' || rest === 'all' || rest === '*') {
        computerUseGuard.setAllowApps([]);
        return {
          handled: true,
          output: `🔓 **Window Scope Lock Cleared**\nDesktop control can now target any visible non-sensitive window.`,
          stats: { apiCalls: 0, tokens: 0 },
        };
      }
      const apps = rest.split(/[,|]+/).map((s) => s.trim()).filter(Boolean);
      const updated = computerUseGuard.setAllowApps(apps);
      return {
        handled: true,
        output: `🔒 **Window Scope Lock Updated**\nAllowed apps/titles: \`${updated.allowApps.join(', ')}\``,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'windows' || sub === 'win' || sub === 'list') {
      const wins = await desktopDriver.listWindows(rest);
      const lines = wins.slice(0, 25).map((w) =>
        `  ${w.isActive ? '👉' : '•'} [${w.handle}] **${w.processName || 'app'}** — ${w.title} (${w.bounds.width}x${w.bounds.height})`
      );
      return {
        handled: true,
        output: wins.length > 0
          ? `🪟 **Visible Desktop Windows (${wins.length})**\n\n${lines.join('\n')}`
          : '🪟 No matching visible windows found.',
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'focus') {
      if (!rest) {
        return { handled: true, output: 'Usage: `/desktop focus <title|process|handle>`', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = await runDesktopOperation(owner, 'focus', () => desktopDriver.focusWindow(rest));
      return {
        handled: true,
        output: res.success
          ? `🎯 Focused window: **${res.window?.processName || 'app'}** — ${res.window?.title || rest}`
          : `❌ Focus failed: ${res.error}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'hotkey' || sub === 'key') {
      if (!rest) {
        return { handled: true, output: 'Usage: `/desktop hotkey ctrl+s`', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = await runDesktopOperation(owner, 'hotkey', () => desktopDriver.sendHotkey(rest));
      return {
        handled: true,
        output: res.success ? `⌨️ Sent hotkey: \`${rest}\`` : `❌ Blocked/Failed: ${res.error}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    if (sub === 'type') {
      if (!rest) {
        return { handled: true, output: 'Usage: `/desktop type <text>`', stats: { apiCalls: 0, tokens: 0 } };
      }
      const res = await runDesktopOperation(owner, 'type', () => desktopDriver.typeText(rest));
      return {
        handled: true,
        output: res.success ? `⌨️ Typed ${rest.length} character(s).` : `❌ Blocked/Failed: ${res.error}`,
        stats: { apiCalls: 0, tokens: 0 },
      };
    }

    // Default: status + remote tunnel endpoints + interactive session health + host resources summary
    const [sessionHealth, screen, activeWin, net, resources] = await Promise.all([
      desktopDriver.getSessionHealth().catch(() => null),
      desktopDriver.getScreenInfo().catch(() => null),
      desktopDriver.getActiveWindow().catch(() => null),
      remoteTunnel.inspect(port, Boolean((ctx as any)?.flags?.probe)).catch(() => null),
      hostResourceCollector
        .collect({ includeSlow: true, workspaceRoot: pathGuard.getWorkspaceRoot(), sampleWindowMs: 80 })
        .catch(() => hostResourceCollector.getCachedSnapshot({ workspaceRoot: pathGuard.getWorkspaceRoot() })),
    ]);
    const policy = computerUseGuard.getPolicy();

    const urlLines: string[] = [];
    if (net?.tailscale?.url) urlLines.push(`  • Tailscale HTTPS: \`${net.tailscale.url}\``);
    if (net?.lanUrls?.length) urlLines.push(...net.lanUrls.slice(0, 4).map((u) => `  • LAN: \`${u}\``));

    const sessionLine = sessionHealth
      ? sessionHealth.interactive
        ? `🟢 Interactive (Session #${sessionHealth.sessionId ?? '?'}, ${sessionHealth.userName})`
        : `🔴 Isolated (Session #${sessionHealth.sessionId ?? 0}, ${sessionHealth.userName} — GUI 차단됨)`
      : '(unknown)';

    const out = [
      `🖥️ **Remote Desktop & Computer Use Status**`,
      `• **Platform:** \`${process.platform}\`${screen ? ` (${screen.virtualWidth}x${screen.virtualHeight}, DPI ${screen.dpiScale}x)` : ''}`,
      `• **Resources:** ${formatResourceSummaryLine(resources)}`,
      `• **Desktop Session:** ${sessionLine}`,
      ...(sessionHealth && !sessionHealth.interactive && sessionHealth.remediation
        ? [`• **Fix:** \`${sessionHealth.remediation}\``]
        : []),
      `• **Active Window:** ${activeWin ? `**${activeWin.processName || 'app'}** — ${activeWin.title}` : '(unknown)'}`,
      `• **Kill-Switch:** ${policy.killSwitchEngaged ? '🛑 ENGAGED (Stopped)' : '🟢 Ready'}`,
      `• **Scope Lock (allowApps):** ${policy.allowApps.length ? `\`${policy.allowApps.join(', ')}\`` : '(unrestricted)'}`,
      `• **Web Cockpit:** Open dashboard -> Click **Remote (🖥️)** button`,
      ...(urlLines.length ? [`\n📡 **Phone / Remote Access Endpoints (port ${port})**\n${urlLines.join('\n')}`] : []),
      `\nCommands: \`/desktop resources\`, \`/desktop snap\`, \`/desktop windows\`, \`/desktop focus <app>\`, \`/desktop allow <app1,app2|clear>\`, \`/desktop stop\`, \`/desktop resume\`, \`/desktop help\``,
    ].join('\n');

    return {
      handled: true,
      output: out,
      stats: { apiCalls: 0, tokens: 0 },
    };
  },
};

export default desktopHandler;
