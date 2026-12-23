// src/modules/desktop/remote-tunnel.ts
// Remote Access Endpoint Discovery (LAN IPv4, Tailscale Tailnet, Cloudflare Tunnel)

import os from 'os';
import { execFile } from 'child_process';
import { isTestEnvironment } from '../../infra/paths.js';
import { DEFAULT_SERVER_PORT } from '../../infra/defaults.js';
import config from '../../infra/config/index.js';

export interface RemoteAccessReport {
  localPort: number;
  lanUrls: string[];
  tailscale: {
    available: boolean;
    active: boolean;
    dnsName?: string;
    ip?: string;
    url?: string;
  };
  cloudflared: {
    available: boolean;
  };
  recommendedCommands: string[];
}

function runProbe(cmd: string, args: string[], timeoutMs: number = 2000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) return reject(err);
      resolve(String(stdout || ''));
    });
  });
}

function resolveDefaultServerPort(port?: number): number {
  if (typeof port === 'number' && Number.isFinite(port) && port > 0) return port;
  return Number(process.env.PORT) || Number(config.get('server.port', DEFAULT_SERVER_PORT)) || DEFAULT_SERVER_PORT;
}

export function getLocalLanAddresses(port?: number): string[] {
  const effectivePort = resolveDefaultServerPort(port);
  const urls: string[] = [`http://127.0.0.1:${effectivePort}`];
  try {
    const nets = os.networkInterfaces();
    for (const ifaceList of Object.values(nets)) {
      if (!Array.isArray(ifaceList)) continue;
      for (const iface of ifaceList) {
        if (iface && iface.family === 'IPv4' && !iface.internal && iface.address) {
          urls.push(`http://${iface.address}:${effectivePort}`);
        }
      }
    }
  } catch {
    // Ignore interface enumeration failures in constrained sandboxes
  }
  return Array.from(new Set(urls));
}

export class RemoteTunnelInspector {
  async inspect(port?: number, forceProbe: boolean = false): Promise<RemoteAccessReport> {
    const effectivePort = resolveDefaultServerPort(port);
    const lanUrls = getLocalLanAddresses(effectivePort);
    const report: RemoteAccessReport = {
      localPort: effectivePort,
      lanUrls,
      tailscale: { available: false, active: false },
      cloudflared: { available: false },
      recommendedCommands: [
        `tailscale serve --bg http://127.0.0.1:${effectivePort}`,
        `cloudflared tunnel --url http://127.0.0.1:${effectivePort}`,
      ],
    };

    if (isTestEnvironment() && !forceProbe) {
      return report;
    }

    // Probe Tailscale status JSON (fast non-blocking)
    try {
      const tsJson = await runProbe('tailscale', ['status', '--json'], 2000);
      report.tailscale.available = true;
      const parsed: any = JSON.parse(tsJson);
      const self = parsed?.Self;
      if (self && self.Online !== false) {
        const dnsName = typeof self.DNSName === 'string' ? self.DNSName.replace(/\.+$/, '') : undefined;
        const tsIp = Array.isArray(self.TailscaleIPs) ? self.TailscaleIPs.find((ip: string) => ip.includes('.')) : undefined;
        report.tailscale.active = Boolean(dnsName || tsIp);
        if (dnsName) report.tailscale.dnsName = dnsName;
        if (tsIp) report.tailscale.ip = tsIp;
        if (dnsName) {
          report.tailscale.url = `https://${dnsName}`;
        } else if (tsIp) {
          report.tailscale.url = `http://${tsIp}:${effectivePort}`;
        }
      }
    } catch {
      // Tailscale not installed or offline
    }

    // Probe Cloudflare Tunnel CLI availability
    try {
      const whichCmd = process.platform === 'win32' ? 'where' : 'which';
      const cfOut = await runProbe(whichCmd, ['cloudflared'], 1500);
      if (cfOut.trim().length > 0) {
        report.cloudflared.available = true;
      }
    } catch {
      // cloudflared not installed
    }

    return report;
  }
}

export const remoteTunnel = new RemoteTunnelInspector();
export default remoteTunnel;
