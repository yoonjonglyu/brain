import { execFile } from 'child_process';
import { promisify } from 'util';
import os from 'os';
import { definePlugin } from '@ryuislabs/brain-plugin-sdk';

const execFileAsync = promisify(execFile);

const SECRET_PATTERNS = [
  /\b(?:sk-[a-zA-Z0-9_-]{16,}|sk-ant-[a-zA-Z0-9_-]{16,}|sk-proj-[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{20,}|ghp_[a-zA-Z0-9]{20,}|gho_[a-zA-Z0-9]{20,}|github_pat_[0-9A-Za-z_]{20,}|xox[baprs]-[0-9A-Za-z-]{10,}|xapp-[0-9A-Za-z-]{20,}|AKIA[0-9A-Z]{16}|hf_[0-9A-Za-z]{20,}|bk_live_[a-zA-Z0-9_-]{12,})\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
  /\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/g,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /(Bearer\s+)[A-Za-z0-9._-]{16,}/gi,
];

export function maskSensitiveClipboardText(text) {
  let masked = String(text || '');
  let redactedCount = 0;
  for (const re of SECRET_PATTERNS) {
    masked = masked.replace(re, (match, prefix) => {
      redactedCount++;
      return typeof prefix === 'string' && prefix.trim().toLowerCase() === 'bearer'
        ? `${prefix}[REDACTED]`
        : '[REDACTED_SECRET]';
    });
  }
  return { text: masked, redactedCount };
}

function encodePs(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

export default definePlugin({
  name: 'clipboard-tools',
  version: '0.1.0',
  description: 'OS-native clipboard read/write utilities with automatic secret masking.',
  tools: [
    {
      name: 'clipboard_tools',
      description: 'Read or write plain text on the local OS clipboard with automatic secret redaction.',
      version: '0.1.0',
      category: 'utility',
      invocationMode: 'object',
      functions: [
        {
          name: 'readClipboardAsync',
          description: 'Read current plain-text clipboard contents with automatic API key / Bearer token redaction.',
          riskTier: 2,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              maxChars: { type: 'number', description: 'Max characters to return (default 4000).' },
            },
          },
        },
        {
          name: 'writeClipboardAsync',
          description: 'Copy plain text to the local OS clipboard.',
          riskTier: 2,
          idempotent: true,
          parameters: {
            type: 'object',
            properties: {
              text: { type: 'string', description: 'Text to copy into the clipboard.' },
            },
            required: ['text'],
          },
        },
      ],
      execute: {
        async readClipboardAsync({ maxChars = 4000 } = {}) {
          const platform = os.platform();
          let raw = '';
          if (platform === 'win32') {
            const { stdout } = await execFileAsync(
              'powershell.exe',
              ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePs('Get-Clipboard -Raw')],
              { windowsHide: true, timeout: 10_000 }
            );
            raw = String(stdout || '');
          } else if (platform === 'darwin') {
            const { stdout } = await execFileAsync('pbpaste', [], { timeout: 10_000 });
            raw = String(stdout || '');
          } else {
            const { stdout } = await execFileAsync('xclip', ['-selection', 'clipboard', '-o'], { timeout: 10_000 });
            raw = String(stdout || '');
          }
          const limit = Math.max(100, Math.min(20_000, Number(maxChars) || 4000));
          const sliced = raw.slice(0, limit);
          const res = maskSensitiveClipboardText(sliced);
          return { platform, length: raw.length, truncated: raw.length > limit, redactedCount: res.redactedCount, text: res.text };
        },
        async writeClipboardAsync({ text } = {}) {
          const value = String(text ?? '');
          const platform = os.platform();
          if (platform === 'win32') {
            const b64 = Buffer.from(value, 'utf8').toString('base64');
            const script = `$t=[System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}')); Set-Clipboard -Value $t`;
            await execFileAsync(
              'powershell.exe',
              ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePs(script)],
              { windowsHide: true, timeout: 10_000 }
            );
          } else if (platform === 'darwin') {
            await execFileAsync('sh', ['-c', 'pbcopy'], { input: value, timeout: 10_000 });
          } else {
            await execFileAsync('xclip', ['-selection', 'clipboard'], { input: value, timeout: 10_000 });
          }
          return { success: true, platform, copiedChars: value.length };
        },
      },
    },
  ],
});
